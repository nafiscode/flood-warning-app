"""Each gauge's proposed warning area: its own tambon plus the tambons its water passes through
downstream, and nothing else. Synthetic grids only: no rasters, no network, no database."""

from __future__ import annotations

import re

import numpy as np
import pytest
import shapely
from rasterio.transform import from_origin

from basins import areas, flow

EAST, SOUTH, NORTH = 2, 8, 128


# --------------------------------------------------------------------------- the traced line

def test_path_cells_follows_the_pointer_from_the_gauge_to_the_end_and_nothing_else():
    """Starts at the gauge cell; leaves out upstream cells and a stream joining downstream."""
    p = np.zeros((6, 8), "uint8")
    p[2, 0:4] = EAST          # the river: upstream (cols 0-1), the gauge at col 2
    p[2, 4] = SOUTH           # it turns
    p[3, 4] = EAST
    p[3, 5] = EAST            # (3, 6) has no pointer: the sea
    p[0:2, 5] = SOUTH         # a side stream, joining downstream of the gauge
    p[2, 5] = SOUTH
    got = areas.path_cells(p, (2, 2), (3, 6))
    assert got == [(2, 2), (2, 3), (2, 4), (3, 4), (3, 5), (3, 6)]


def test_path_cells_stops_at_the_end_cell_and_refuses_one_the_water_never_reaches():
    p = np.full((1, 6), EAST, "uint8")
    assert areas.path_cells(p, (0, 1), (0, 3)) == [(0, 1), (0, 2), (0, 3)]
    with pytest.raises(ValueError):
        areas.path_cells(p, (0, 3), (0, 1))


# --------------------------------------------------------------------------- the rule

def test_pick_area_own_tambon_path_and_manual_only():
    got = areas.pick_area(
        "900101",
        {"900101": 0.1,      # own: in even with a short path
         "900102": 0.49,     # a sliver: out
         "900103": 0.5,      # in
         "900199": 4.0},     # on the path: in, whatever zone it is in
        {"950101": "manual"},
        0.5)
    assert got == {"900101": "path", "900103": "path", "900199": "path", "950101": "manual"}


def test_pick_area_a_manual_entry_never_relabels_the_path():
    got = areas.pick_area("900101", {"900102": 2.0, "900103": 0.2},
                          {"900101": "manual", "900102": "manual", "900103": "manual"}, 0.5)
    assert got == {"900101": "path", "900102": "path", "900103": "manual"}


def test_pick_area_is_never_empty():
    assert areas.pick_area("900101", {}, {}, 0.5) == {"900101": "path"}


# --------------------------------------------------------------------------- one run, end to end

class FakeGrids:
    """A 3 km river flowing east along row 5, over four tambons of which the last is crossed for a
    sliver only; column 0-19 is upstream of the gauge."""

    def __init__(self):
        self.transform = from_origin(700_000.0, 700_000.0, 30.0, 30.0)
        self.crs = "EPSG:32647"
        self.cell_km2 = 0.0009
        self.pointer = np.zeros((11, 120), "uint8")
        self.pointer[5, :110] = EAST
        self.accum = np.ones((11, 120), "float32")
        self.accum[5, :111] = 50_000.0
        cuts = [("900101", 0, 20), ("900102", 20, 60), ("900103", 60, 106), ("900104", 106, 120)]
        grid = np.zeros((11, 120), "uint16")
        tams = []
        for i, (code, a, b) in enumerate(cuts):
            grid[:, a:b] = i + 1
            x0, x1 = 700_000 + 30 * a, 700_000 + 30 * b
            lo, la = self.lonlat([0, 0, 10, 10], [a, b - 1, b - 1, a])
            box = shapely.box(min(lo), min(la) - 0.001, max(lo) + 0.00013, max(la) + 0.001)
            tams.append({"code": code, "name_th": f"ต.{code}", "name_en": f"T{code}", "geometry": box,
                         "_x": (x0, x1)})
        self.tambons = (grid, tams)

    def lonlat(self, rows, cols):
        return flow.to_lonlat(self.transform, self.crs, rows, cols)

    @property
    def dem(self):
        return np.full(self.pointer.shape, 5.0, "float32")

    def water_called(self, lon, lat):
        return None, None


CFG = {"snap_cells": 3, "snap_main_frac": 0.3, "snap_min_cells": 1000, "snap_warn_m": 900,
       "gauges": {"min_path_km": 1.0}, "gauge_areas": {"min_tambon_path_km": 0.5, "manual": {}}}


def zones_for(g, *gauges):
    out = []
    for code, col, armed in gauges:
        lo, la = g.lonlat([5], [col])
        out.append({"code": code, "armed": armed, "lon": lo[0], "lat": la[0]})
    return [{"basin": "kolok", "tambons": ["900101", "900102", "900103", "900104"], "gauges": out}]


def test_build_traces_downstream_from_the_gauge():
    g = FakeGrids()
    (r,) = areas.build(g, zones_for(g, ("G1", 25, True)), CFG)
    # 900101 is upstream; 900104 is crossed for about 0.15 km
    assert r["area"] == {"900102": "path", "900103": "path"}
    assert r["own"] == "900102"
    assert r["path_km"]["900103"] == pytest.approx(46 * 0.03, abs=0.02)


def test_build_adds_path_tambons_outside_the_zone_and_the_report_marks_them():
    g = FakeGrids()
    zones = zones_for(g, ("G1", 25, True))
    zones[0]["tambons"] = ["900101", "900102"]
    results = areas.build(g, zones, CFG)
    assert results[0]["area"] == {"900102": "path", "900103": "path"}
    md = areas.report_md(zones, results, {})
    (line,) = [l for l in md.splitlines() if l.startswith("- 900103")]
    assert "outside the zone" in line
    assert "outside the zone" not in [l for l in md.splitlines() if l.startswith("- 900102")][0]


# --------------------------------------------------------------------------- where the path ends

def test_a_path_that_ends_in_an_inland_pit_is_flagged_at_the_top_and_keeps_its_list():
    g = FakeGrids()
    g.pointer[5, 70] = 0          # a pit: the water "stops" in the middle of the land
    zones = zones_for(g, ("G1", 25, True))
    lo, la = g.lonlat([5], [109])
    cfg = {**CFG, "mouths": {"kolok": {"zone": "kolok", "point": [lo[0], la[0]],
                                       "name": {"en": "Kolok River"}}}}
    results = areas.build(g, zones, cfg)
    (r,) = results
    assert r["stops_short"] and r["area"]
    assert r["mouth_km"] == pytest.approx(39 * 0.03, abs=0.03)
    md = areas.report_md(zones, results, {})
    top = md[:md.index("\n## ")]
    assert "G1" in top and "PATH STOPS SHORT" in top and "1.2 km" in top
    assert "## PATH STOPS SHORT: G1 (kolok, armed)" in md
    assert f"{r['end'][1]:.5f}, {r['end'][0]:.5f}" in md


def test_a_path_that_ends_at_a_mouth_or_the_sea_is_not_flagged():
    g = FakeGrids()
    zones = zones_for(g, ("G1", 25, True))
    (inland,) = areas.build(g, zones, CFG)      # ends in a tambon on 5 m ground, no mouth
    assert inland["stops_short"]

    lo, la = g.lonlat([5], [100])               # 0.3 km from the end
    cfg = {**CFG, "mouths": {"m": {"zone": "kolok", "point": [lo[0], la[0]], "name": {"en": "M"}}}}
    (at_mouth,) = areas.build(g, zones, cfg)
    assert not at_mouth["stops_short"]
    assert "PATH STOPS SHORT" not in areas.report_md(zones, [at_mouth], {})

    g.tambons[0][:, 111:] = 0                   # open water beyond the end: outside every tambon
    sea = g.dem.copy()
    sea[:, 111:] = np.nan
    type(g).dem = property(lambda self: sea)
    try:
        (at_sea,) = areas.build(g, zones, CFG)
    finally:
        type(g).dem = property(lambda self: np.full(self.pointer.shape, 5.0, "float32"))
    assert not at_sea["stops_short"]


# --------------------------------------------------------------------------- what was left out

def test_the_report_lists_slivers_crossed_and_zone_tambons_beside_the_path():
    g = FakeGrids()
    grid, tams = g.tambons
    grid[0:4, 30:40] = 5          # 60 m from the line, never crossed
    grid[0:1, 60:70] = 6          # 150 m off: within BESIDE_CELLS
    for code in ("900105", "900106"):
        tams.append({"code": code, "name_th": "", "name_en": "", "geometry": shapely.Point(0, 0)})
    zones = zones_for(g, ("G1", 25, True))
    zones[0]["tambons"] += ["900105", "900106"]
    results = areas.build(g, zones, CFG)
    md = areas.report_md(zones, results, {})
    crossed = next(l for l in md.splitlines() if "crossed, NOT added" in l)
    assert "900104 0.1 km" in crossed
    beside = next(l for l in md.splitlines() if "beside the path, NOT added" in l)
    assert "900105" in beside and "900106" in beside
    assert "900104" not in beside and "900101" not in beside


def test_build_refuses_a_grid_that_is_not_30_m():
    g = FakeGrids()
    zones = zones_for(g, ("G1", 25, True))
    g.transform = from_origin(700_000.0, 700_000.0, 90.0, 90.0)
    with pytest.raises(SystemExit):
        areas.build(g, zones, CFG)


def test_build_gives_no_list_to_a_gauge_with_no_traced_path_or_no_tambon():
    g = FakeGrids()
    short, = areas.build(g, zones_for(g, ("TIDE", 100, False)), CFG)
    assert short["area"] is None and "path" in short["why"]
    zones = zones_for(g, ("SEA", 25, False))
    zones[0]["gauges"][0].update(lon=99.0, lat=5.0)
    off, = areas.build(g, zones, CFG)
    assert off["area"] is None and off["why"]


def test_build_adds_manual_tambons_and_rejects_unknown_codes():
    g = FakeGrids()
    cfg = {**CFG, "gauge_areas": {"min_tambon_path_km": 0.5, "manual": {"G1": {"900101": "manual"}}}}
    (r,) = areas.build(g, zones_for(g, ("G1", 25, True)), cfg)
    assert r["area"]["900101"] == "manual"
    for bad in ({"G1": {"999999": "manual"}}, {"NOPE": {"900101": "manual"}}):
        cfg = {**CFG, "gauge_areas": {"min_tambon_path_km": 0.5, "manual": bad}}
        with pytest.raises(SystemExit):
            areas.build(g, zones_for(g, ("G1", 25, True)), cfg)


# --------------------------------------------------------------------------- the seed

def _result(code, area, armed=True, basin="kolok"):
    return {"basin": basin, "code": code, "armed": armed, "area": area, "why": None if area else "x",
            "own": None, "path_km": {}, "outside_km": 0.0, "snap_m": 0.0,
            "doubtful": False}


def test_the_seed_never_deletes_a_manual_row_and_re_running_it_changes_no_rows():
    sql = areas.seed_sql([_result("X.119A", {"900102": "path", "950101": "manual"})])
    code = "\n".join(l for l in sql.splitlines() if not l.startswith("--")).lower()
    assert "truncate" not in code and "update " not in code and "do update" not in code
    deletes = re.findall(r"delete from public\.gauge_tambons[^;]*;", code)
    assert len(deletes) == 1
    assert "t.reason <> 'manual'" in deletes[0]
    assert "not in ('900102', '950101')" in deletes[0]   # what stays listed is not touched
    inserts = re.findall(r"insert into public\.gauge_tambons[^;]*;", code)
    assert len(inserts) == 1 and "on conflict (station_id, tambon_code) do nothing" in inserts[0]
    assert "s.source = 'thaiwater' and s.code = 'x.119a'" in inserts[0]
    assert "gauge_area_reviews" not in code   # only the row triggers drop a review mark


def test_the_seed_returns_a_gauge_with_no_list_to_the_whole_zone():
    sql = areas.seed_sql([_result("ONE037", None)])
    assert "insert" not in sql.lower()
    assert "t.reason <> 'manual'" in sql and "s.code = 'ONE037'" in sql


# --------------------------------------------------------------------------- the report

def test_the_report_lists_the_tambons_left_with_no_armed_gauge_first():
    zones = [{"basin": "kolok", "tambons": ["900101", "900102", "900103"], "gauges": [
        {"code": "A", "armed": True}, {"code": "B", "armed": False}]}]
    md = areas.report_md(zones, [_result("A", {"900103": "path"}), _result("B", {"900101": "path"}, False)], {})
    table = md[md.index("## Zone kolok"):]
    rows = [l for l in table.splitlines() if l.startswith("| 9001")]
    assert rows == ["| 900101 |  | A | **none** |", "| 900102 |  | A | **none** |", "| 900103 |  | A | A |"]


def test_the_report_keeps_an_armed_gauge_without_a_list_on_its_whole_zone():
    zones = [{"basin": "kolok", "tambons": ["900101"], "gauges": [{"code": "A", "armed": True}]}]
    md = areas.report_md(zones, [_result("A", None)], {})
    assert "| 900101 |  | A | A |" in md


# --------------------------------------------------------------------------- refusing to guess

def test_missing_input_is_named(tmp_path):
    for name in ("pointer.tif", "accum.tif", "dem.tif"):
        (tmp_path / name).write_bytes(b"x")
    cfg = {"pointer": tmp_path / "pointer.tif", "accumulation": tmp_path / "accum.tif",
           "dem_raw": tmp_path / "dem.tif"}
    assert areas.missing_input(cfg, tmp_path / "zones.json").name == "zones.json"
    (tmp_path / "zones.json").write_text("[]")
    assert areas.missing_input(cfg, tmp_path / "zones.json") is None
    (tmp_path / "dem.tif").unlink()
    assert areas.missing_input(cfg, tmp_path / "zones.json").name == "dem.tif"


def test_the_report_says_console_rows_are_not_shown():
    assert "admin console are not shown" in areas.report_md([], [], {})
