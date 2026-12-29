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
    zone = {"900101", "900102", "900103", "900104", "900105"}
    got = areas.pick_area(
        zone, "900101",
        {"900101": 0.1,      # own: in even with a short path
         "900102": 0.49,     # a sliver: out
         "900103": 0.5,      # in
         "900199": 4.0},     # crossed but not in the zone: not added
        {"950101": "manual"},  # outside the zone: in
        0.5)
    # 900104 and 900105 are zone tambons the water never reaches (upstream): out
    assert got == {"900101": "path", "900103": "path", "950101": "manual"}


def test_pick_area_keeps_the_own_tambon_outside_the_zone():
    assert areas.pick_area(set(), "900101", {}, {}, 0.5) == {"900101": "path"}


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


def test_build_names_tambons_crossed_outside_the_zone_without_adding_them():
    g = FakeGrids()
    zones = zones_for(g, ("G1", 25, True))
    zones[0]["tambons"] = ["900101", "900102"]
    (r,) = areas.build(g, zones, CFG)
    assert r["area"] == {"900102": "path"}
    assert set(r["outside_zone"]) == {"900103"}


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
            "own": None, "path_km": {}, "outside_zone": {}, "outside_km": 0.0, "snap_m": 0.0,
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
